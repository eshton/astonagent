import type { Chunk, Embedder, RetrievedChunk, Retriever } from "./types.js";

export interface EmbeddingRetrieverOptions {
  /** Results per query. Default 4. */
  limit?: number;
  /** Drop results below this cosine similarity. Default 0 (keep everything). */
  minScore?: number;
}

/**
 * Cosine similarity over precomputed chunk vectors.
 *
 * Vectors are built once, lazily, on the first query — so constructing this at
 * module scope costs nothing at import time and a cold Worker isn't billed for
 * embeddings it may never use.
 */
export function embeddingRetriever(
  chunks: Chunk[],
  embedder: Embedder,
  opts: EmbeddingRetrieverOptions = {},
): Retriever {
  const defaultLimit = opts.limit ?? 4;
  const minScore = opts.minScore ?? 0;

  // Shared promise, so concurrent first requests embed the corpus once.
  let indexed: Promise<{ chunk: Chunk; vector: number[] }[]> | null = null;
  const index = () => {
    indexed ??= (async () => {
      if (chunks.length === 0) return [];
      const vectors = await embedder.embed(chunks.map(chunkText));
      if (vectors.length !== chunks.length) {
        throw new Error(`Embedder returned ${vectors.length} vectors for ${chunks.length} chunks`);
      }
      return chunks.map((chunk, i) => ({ chunk, vector: vectors[i]! }));
    })();
    return indexed;
  };

  return {
    async retrieve(query, retrieveOpts) {
      const limit = retrieveOpts?.limit ?? defaultLimit;
      const entries = await index();
      if (entries.length === 0) return [];

      const [queryVector] = await embedder.embed([query]);
      if (!queryVector) return [];

      const scored: RetrievedChunk[] = [];
      for (const entry of entries) {
        const score = cosine(queryVector, entry.vector);
        if (score >= minScore) scored.push({ chunk: entry.chunk, score });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, limit);
    },
  };
}

/** Embed the heading path alongside the body, matching what the chunk means. */
function chunkText(chunk: Chunk): string {
  return chunk.headings.length ? `${chunk.headings.join(" › ")}\n${chunk.text}` : chunk.text;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export interface OpenAICompatibleEmbedderOptions {
  /** Embedding model, e.g. "nomic-embed-text" or "text-embedding-3-small". */
  model: string;
  apiKey?: string;
  /**
   * Base URL of an OpenAI-compatible API. Defaults to Ollama Cloud, which is
   * what the hosted sites use; pass OpenAI's or a local daemon's instead.
   */
  baseURL?: string;
}

/**
 * Embedder backed by any OpenAI-compatible `/v1/embeddings` endpoint — Ollama
 * (cloud or local), OpenAI, and most compatible gateways.
 */
export function openAICompatibleEmbedder(opts: OpenAICompatibleEmbedderOptions): Embedder {
  const baseURL = opts.baseURL ?? "https://ollama.com/v1";
  const apiKey = opts.apiKey ?? process.env.OLLAMA_API_KEY ?? process.env.OPENAI_API_KEY ?? "";

  return {
    async embed(texts) {
      if (texts.length === 0) return [];
      const res = await fetch(`${baseURL.replace(/\/$/, "")}/embeddings`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ model: opts.model, input: texts }),
      });
      if (!res.ok) {
        throw new Error(`Embedding request failed: ${res.status} ${await res.text()}`);
      }
      const json = (await res.json()) as { data?: { embedding: number[]; index?: number }[] };
      const data = json.data ?? [];
      // The spec allows results out of order; sort by index when present.
      const ordered = data.every((d) => typeof d.index === "number")
        ? [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
        : data;
      return ordered.map((d) => d.embedding);
    },
  };
}
