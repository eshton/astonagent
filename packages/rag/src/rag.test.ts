import { describe, expect, it, vi } from "vitest";
import { composeSkills } from "@astonagent/core";
import { chunkMarkdown, chunkSite } from "./chunk.js";
import { keywordRetriever } from "./keyword.js";
import { embeddingRetriever } from "./embedding.js";
import { groundingSkill } from "./skill.js";
import type { Embedder, SiteDocument } from "./types.js";

const PRICING_DOC: SiteDocument = {
  id: "pricing",
  title: "Pricing",
  url: "/pricing",
  text: `# Pricing

Our standard callout fee is 12000 HUF including VAT.

## Emergency callouts

Outside business hours the callout fee is 20000 HUF.

## Payment

We accept bank transfer and cash.`,
};

const HOURS_DOC: SiteDocument = {
  id: "hours",
  title: "Opening hours",
  url: "/contact",
  text: `# Opening hours

We are open weekdays from 8am to 5pm. Closed at weekends.`,
};

describe("chunkMarkdown", () => {
  it("splits on headings and records the heading path", () => {
    const chunks = chunkMarkdown(PRICING_DOC);

    expect(chunks.length).toBeGreaterThan(1);
    const emergency = chunks.find((c) => c.text.includes("20000"));
    expect(emergency?.headings).toEqual(["Pricing", "Emergency callouts"]);
  });

  it("carries document identity onto every chunk for citation", () => {
    for (const chunk of chunkMarkdown(PRICING_DOC)) {
      expect(chunk.documentId).toBe("pricing");
      expect(chunk.title).toBe("Pricing");
      expect(chunk.url).toBe("/pricing");
    }
  });

  it("keeps the heading text searchable in the chunk body", () => {
    const chunks = chunkMarkdown(PRICING_DOC);
    expect(chunks.some((c) => c.text.includes("Emergency callouts"))).toBe(true);
  });

  it("splits an oversized section on paragraph boundaries", () => {
    const long = Array.from({ length: 12 }, (_, i) => `Paragraph number ${i} with some text.`);
    const chunks = chunkMarkdown(
      { id: "d", title: "D", text: `# Heading\n\n${long.join("\n\n")}` },
      { maxChars: 120 },
    );

    expect(chunks.length).toBeGreaterThan(1);
    // No chunk ends mid-sentence.
    for (const chunk of chunks) expect(chunk.text.trim().endsWith(".")).toBe(true);
  });

  it("gives every chunk a unique id", () => {
    const chunks = chunkSite([PRICING_DOC, HOURS_DOC]);
    expect(new Set(chunks.map((c) => c.id)).size).toBe(chunks.length);
  });
});

describe("keywordRetriever", () => {
  const retriever = keywordRetriever(chunkSite([PRICING_DOC, HOURS_DOC]));

  it("finds the chunk that answers the question", async () => {
    const [top] = await retriever.retrieve("what are your opening hours");
    expect(top?.chunk.documentId).toBe("hours");
  });

  it("distinguishes between two similar sections of one page", async () => {
    const [top] = await retriever.retrieve("emergency callout fee");
    expect(top?.chunk.text).toContain("20000");
  });

  it("returns nothing when the site does not cover the question", async () => {
    expect(await retriever.retrieve("kubernetes autoscaling")).toEqual([]);
  });

  it("respects the result limit", async () => {
    const results = await retriever.retrieve("callout fee", { limit: 1 });
    expect(results).toHaveLength(1);
  });

  it("matches accented Hungarian terms", async () => {
    const hu = keywordRetriever(
      chunkSite([{ id: "hu", title: "Árak", text: "# Árak\n\nA kiszállási díj 12000 forint." }]),
    );
    const [top] = await hu.retrieve("kiszállási díj");
    expect(top?.chunk.documentId).toBe("hu");
  });

  it("handles an empty corpus without throwing", async () => {
    expect(await keywordRetriever([]).retrieve("anything")).toEqual([]);
  });
});

describe("embeddingRetriever", () => {
  /** Deterministic stand-in: vector is per-term presence, so cosine is meaningful. */
  function fakeEmbedder(vocabulary: string[]): Embedder {
    return {
      embed: vi.fn(async (texts: string[]) =>
        texts.map((t) => vocabulary.map((word) => (t.toLowerCase().includes(word) ? 1 : 0))),
      ),
    };
  }

  it("ranks by cosine similarity to the query", async () => {
    const embedder = fakeEmbedder(["hours", "weekdays", "callout", "vat"]);
    const retriever = embeddingRetriever(chunkSite([PRICING_DOC, HOURS_DOC]), embedder);

    const [top] = await retriever.retrieve("weekdays hours");
    expect(top?.chunk.documentId).toBe("hours");
  });

  it("embeds the corpus once across queries", async () => {
    const embedder = fakeEmbedder(["callout"]);
    const retriever = embeddingRetriever(chunkSite([PRICING_DOC]), embedder);

    await retriever.retrieve("callout");
    await retriever.retrieve("callout");

    // One batch for the corpus, then one per query.
    expect((embedder.embed as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(3);
  });

  it("throws if the embedder returns the wrong number of vectors", async () => {
    const broken: Embedder = { embed: async () => [[1, 0]] };
    const retriever = embeddingRetriever(chunkSite([PRICING_DOC, HOURS_DOC]), broken);

    await expect(retriever.retrieve("anything")).rejects.toThrow(/vectors for/);
  });
});

describe("groundingSkill", () => {
  const retriever = keywordRetriever(chunkSite([PRICING_DOC, HOURS_DOC]));

  it("composes through the normal skill path", () => {
    const composed = composeSkills({
      system: "Base prompt.",
      skills: [groundingSkill({ retriever, subject: "Acme Electrical" })],
    });

    expect(composed.tools.map((t) => t.name)).toContain("search_site");
    expect(composed.system).toContain("Base prompt.");
    expect(composed.system).toContain("Acme Electrical");
  });

  it("instructs the model not to invent facts", () => {
    const skill = groundingSkill({ retriever });
    expect(skill.instructions).toMatch(/never state a price/i);
    expect(skill.instructions).toMatch(/cite/i);
  });

  it("returns excerpts with a citable source", async () => {
    const skill = groundingSkill({ retriever });
    const tool = skill.tools![0]!;

    const result = (await tool.execute(
      { query: "emergency callout fee" },
      { conversationId: "c", toolUseId: "t" },
    )) as { found: boolean; excerpts: { source: string; url?: string; text: string }[] };

    expect(result.found).toBe(true);
    expect(result.excerpts[0]!.source).toContain("Pricing");
    expect(result.excerpts[0]!.url).toBe("/pricing");
    expect(result.excerpts[0]!.text).toContain("20000");
  });

  it("tells the model to refuse when the site has no answer", async () => {
    const skill = groundingSkill({ retriever });
    const tool = skill.tools![0]!;

    const result = (await tool.execute(
      { query: "kubernetes autoscaling" },
      { conversationId: "c", toolUseId: "t" },
    )) as { found: boolean; message: string };

    expect(result.found).toBe(false);
    expect(result.message).toMatch(/rather than guessing/i);
  });

  it("can be renamed for a site that wants different tool wording", () => {
    const skill = groundingSkill({ retriever, name: "keres_az_oldalon" });
    expect(skill.tools![0]!.name).toBe("keres_az_oldalon");
    expect(skill.instructions).toContain("keres_az_oldalon");
  });
});

// Regressions found by probing the retriever against realistic site content;
// each of these returned the wrong section before the fix.
describe("retrieval quality regressions", () => {
  const retriever = keywordRetriever(chunkSite([PRICING_DOC, HOURS_DOC]));

  it("matches an inflected query term against the indexed form", async () => {
    // "weekend" must reach "weekends", or this lands on the standard fee.
    const [top] = await retriever.retrieve("how much is a weekend callout");
    expect(top?.chunk.text).toContain("20000");
  });

  it("matches a shorter query term against a longer indexed one", async () => {
    // "open" must reach "opening".
    const [top] = await retriever.retrieve("are you open on saturday");
    expect(top?.chunk.documentId).toBe("hours");
  });

  it("ignores short function words that would otherwise match prose", async () => {
    // "on" appears in "on site"; alone it must not retrieve anything.
    expect(await retriever.retrieve("on")).toEqual([]);
  });

  it("drops chunks that are only a heading", () => {
    // The H1 here is immediately followed by an H2, so the H1 section has no
    // body of its own. A bodyless chunk is short, and would outrank the real
    // answer on length normalisation.
    const chunks = chunkMarkdown({
      id: "d",
      title: "D",
      text: "# Contact\n\n## Opening hours\n\nWeekdays 8 to 5.",
    });

    expect(chunks.map((c) => c.text)).not.toContain("Contact");
    expect(chunks).toHaveLength(1);
  });

  it("keeps a document that has no headings at all", () => {
    const chunks = chunkMarkdown({ id: "d", title: "D", text: "Just a sentence." });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text).toBe("Just a sentence.");
  });

  it("tells sibling sections of one page apart despite the shared page heading", async () => {
    // Every chunk inherits the page's H1, so boosting ancestors as heavily as
    // the chunk's own heading would blur the sections together.
    const [top] = await retriever.retrieve("payment methods");
    expect(top?.chunk.headings.at(-1)).toBe("Payment");
  });

  it("does not repeat the page title when it duplicates the top heading", async () => {
    const tool = groundingSkill({ retriever }).tools![0]!;
    const result = (await tool.execute(
      { query: "emergency callout" },
      { conversationId: "c", toolUseId: "t" },
    )) as { excerpts: { source: string }[] };

    expect(result.excerpts[0]!.source).toBe("Pricing › Emergency callouts");
  });
});
