import { memoryStore } from "@astonagent/db";
import { defineSkill } from "@astonagent/core";
import { ollama } from "@astonagent/providers";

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

/** One skill set per persona — the tab switcher in the widget picks between them. */
const siteAgent = defineSkill({
  name: "site-agent",
  description: "Answers questions about this business.",
  instructions: [
    "You answer questions about this business only.",
    "If you are asked about anything else, say so and point the visitor at the contact form.",
    "Never invent prices, opening hours, or availability. If you do not know, say so.",
  ].join("\n"),
});

const generalAgent = defineSkill({
  name: "general-agent",
  description: "A general-purpose assistant.",
  instructions: "You are a concise, friendly general-purpose assistant.",
});

export function skillsForPersona(persona: unknown) {
  return persona === "site" ? [siteAgent] : [generalAgent];
}
