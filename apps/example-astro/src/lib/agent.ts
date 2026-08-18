import { memoryStore } from "@astonagent/db";
import { defineSkill } from "@astonagent/core";
import { ollama } from "@astonagent/providers";
import { chunkSite, groundingSkill, keywordRetriever } from "@astonagent/rag";
import { SITE_CONTENT } from "./content.js";

/**
 * Two client sites served by one backend, keyed by the origin their widget is
 * served from. In a real deployment this comes from a database; a literal is
 * enough to show the shape.
 */
export const SITES: Record<string, string> = {
  "http://localhost:4321": "demo-site",
  "https://demo.example": "demo-site",
};

/**
 * In-memory for the demo, so `pnpm dev` needs no database. Swap for
 * `drizzleStore(db)` — see apps/example — for anything that must survive a
 * restart. Conversation history and the `siteId` partitioning behave the same
 * either way.
 */
export const store = memoryStore();

export const provider = ollama({
  // Ollama Cloud by default; point baseURL at http://localhost:11434/v1 for a
  // local daemon. Without a key the request fails at stream time, not import.
  model: process.env.OLLAMA_MODEL ?? "gpt-oss:20b",
  apiKey: process.env.OLLAMA_API_KEY,
});

/**
 * Indexed once at module load. The corpus for a small-business site is a few
 * dozen chunks, so a lexical index is accurate, costs nothing per request, and
 * needs no embedding API — see the @astonagent/rag README for when to switch
 * to embeddings.
 */
const retriever = keywordRetriever(chunkSite(SITE_CONTENT));

/** One skill set per persona — the tab switcher in the widget picks between them. */
const siteAgent = defineSkill({
  name: "site-agent",
  description: "Answers questions about this business.",
  instructions: [
    "You answer questions about Acme Electrical only.",
    "If you are asked about anything else, say so and point the visitor at the contact form.",
  ].join("\n"),
});

/**
 * Grounding is what stops the site agent inventing a plausible price. The
 * "never state a price that didn't come back from the search" instruction
 * lives in this skill.
 */
const grounding = groundingSkill({ retriever, subject: "Acme Electrical" });

const generalAgent = defineSkill({
  name: "general-agent",
  description: "A general-purpose assistant.",
  instructions: "You are a concise, friendly general-purpose assistant.",
});

export function skillsForPersona(persona: unknown) {
  // The site agent is grounded; the general one deliberately is not, so the
  // difference between the two tabs is visible in the demo.
  return persona === "site" ? [siteAgent, grounding] : [generalAgent];
}
