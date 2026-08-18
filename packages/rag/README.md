# @astonagent/rag

Grounding for astonagent: chunk a site's own content, retrieve the parts that
answer a question, and hand them to the agent as a skill.

Without this an agent asked "what do you charge?" will produce a fluent,
plausible, entirely invented number. Grounding is what separates a site agent
from a chatbot with a system prompt.

## Use

```ts
import { chunkSite, groundingSkill, keywordRetriever } from "@astonagent/rag";

const retriever = keywordRetriever(chunkSite(SITE_CONTENT));

createChatRoute({
  provider,
  store,
  skills: [groundingSkill({ retriever, subject: "Acme Electrical" })],
});
```

`groundingSkill` returns an ordinary `Skill`, so it composes through
`composeSkills` alongside everything else — no special case in the loop.

## Which retriever

**`keywordRetriever` (BM25) is the default, and for a small-business site it is
usually the right answer.** A few dozen chunks is a corpus where lexical search
is accurate; it adds no API call, no per-request latency, no embedding bill, and
nothing to keep in sync, and it runs unchanged in a Worker.

Reach for **`embeddingRetriever`** when the corpus outgrows that, or when
visitors ask in vocabulary the pages never use ("is it dear?" vs "pricing").
It takes any `Embedder`; `openAICompatibleEmbedder` covers Ollama, OpenAI, and
compatible gateways.

```ts
const retriever = embeddingRetriever(
  chunkSite(SITE_CONTENT),
  openAICompatibleEmbedder({ model: "nomic-embed-text" }),
);
```

The corpus is embedded once, lazily, on the first query.

`Retriever` is a one-method interface, so a vector column, Cloudflare
Vectorize, or a hosted search API can back it instead without the skill or the
route changing.

## Retrieval quality

Two behaviours worth knowing, both driven by what actually went wrong when the
retriever was pointed at realistic content:

- **Query terms match by prefix**, so "weekend" finds "weekends" and "open"
  finds "opening". Without it a near-miss silently answers from the wrong
  section — worse than not answering. It also suits Hungarian, where inflection
  is suffixed.
- **A chunk's own heading is boosted; its ancestors are not.** Every chunk on a
  page inherits the page title, so boosting ancestors equally would blur one
  page's sections together.

Chunks that consist only of a heading are dropped: they carry nothing their
children don't, and being short they score well on length normalisation, so
they displace the chunk that actually answers.

## Ingest

`chunkSite` takes `SiteDocument[]` — id, title, optional url, markdown. Where
that comes from is yours: an Astro content collection, `import.meta.glob` over
the same markdown the pages render, or a CMS export. Keeping the agent on the
same source as the pages is the point; a separate copy is a copy that goes
stale.

Chunking splits on headings, keeps the heading path on each chunk for
citations, and packs oversized sections on paragraph boundaries so a split
never lands mid-sentence.
