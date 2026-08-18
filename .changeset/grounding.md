---
"@astonagent/rag": minor
---

New package: grounding for the site agent.

`chunkSite` turns a site's markdown into retrievable chunks; `keywordRetriever` (BM25, in-memory, zero dependencies) or `embeddingRetriever` (any `Embedder`, including `openAICompatibleEmbedder` for Ollama/OpenAI) finds the relevant ones; `groundingSkill` exposes them to the agent as an ordinary `Skill` that composes through `composeSkills` — no special case in the loop.

The skill's instructions carry the guardrails: search before answering, answer only from what came back, never state a price or opening time that didn't, refuse and point at the contact form otherwise, and cite sources. Tool results include a source title and url so citations are real.

`keywordRetriever` is the default deliberately: for a small-business site's few dozen chunks, lexical search is accurate and costs no API call, no latency, and nothing to keep in sync, and it runs unchanged in a Worker. `Retriever` is a one-method interface, so a vector column or Cloudflare Vectorize can back it later without touching the skill or the route — the storage decision stays open until the runtime target is settled.
