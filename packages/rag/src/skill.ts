import { defineSkill, defineTool, type Skill } from "@astonagent/core";
import { z } from "zod";
import type { Retriever, RetrievedChunk } from "./types.js";

export interface GroundingSkillOptions {
  retriever: Retriever;
  /** Tool name the model calls. Default `"search_site"`. */
  name?: string;
  /**
   * What the corpus covers, woven into the tool description and instructions
   * so the model knows when reaching for it is appropriate. Default: a generic
   * "this website".
   */
  subject?: string;
  /** Chunks per search. Default: the retriever's own default. */
  limit?: number;
  /**
   * Replace the default instructions entirely. The defaults tell the model to
   * search before answering, to answer only from what it finds, to cite, and
   * to refuse rather than guess — the WFSZ-3 guardrails.
   */
  instructions?: string;
}

/**
 * A skill that lets the agent search the host site's own content before
 * answering, and requires it to answer from what it finds.
 *
 * This is the difference between a site agent and a general chatbot with a
 * system prompt: without retrieval there is nothing stopping the model from
 * inventing a price or an opening time that reads perfectly plausibly.
 */
export function groundingSkill(opts: GroundingSkillOptions): Skill {
  const name = opts.name ?? "search_site";
  const subject = opts.subject ?? "this website";

  const search = defineTool({
    name,
    description: `Search the content of ${subject}. Use this before answering any question about ${subject} — prices, services, hours, contact details, policies. Returns excerpts with their source.`,
    inputSchema: z.object({
      query: z
        .string()
        .describe("What to look for, in the visitor's own words. Keywords work well."),
    }),
    async execute({ query }) {
      const results = await opts.retriever.retrieve(query, { limit: opts.limit });
      if (results.length === 0) {
        return {
          found: false,
          message: `Nothing in ${subject} covers that. Say you don't know rather than guessing.`,
        };
      }
      return { found: true, excerpts: results.map(toExcerpt) };
    },
  });

  return defineSkill({
    name: "grounding",
    description: `Answers questions about ${subject} from its own content.`,
    instructions:
      opts.instructions ??
      [
        `Questions about ${subject} must be answered from its own content.`,
        `Call \`${name}\` first and base your answer only on what it returns.`,
        "Never state a price, opening time, availability, or contact detail that did not come back from that search — do not infer, estimate, or fill gaps from general knowledge.",
        "If the search returns nothing relevant, say plainly that you don't know and point the visitor at the contact form or email.",
        "Cite the source titles you used.",
      ].join("\n"),
    tools: [search],
  });
}

function toExcerpt(result: RetrievedChunk) {
  const { chunk } = result;
  // A page's H1 usually repeats its title; showing "Pricing › Pricing › Fees"
  // wastes the model's attention and reads badly in a citation.
  const headings = chunk.headings.filter(
    (h, i) => !(i === 0 && h.toLowerCase() === chunk.title.toLowerCase()),
  );
  return {
    source: [chunk.title, ...headings].join(" › "),
    url: chunk.url,
    text: chunk.text,
  };
}
