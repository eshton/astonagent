/** A page (or other unit) of the host site's content, before chunking. */
export interface SiteDocument {
  /** Stable identifier — a path or URL works well. */
  id: string;
  /** Human-readable source, shown in citations. */
  title: string;
  /** Where a visitor can read this. Included in citations when present. */
  url?: string;
  /** Markdown or plain text. */
  text: string;
}

/** A retrievable slice of a document. */
export interface Chunk {
  id: string;
  documentId: string;
  title: string;
  url?: string;
  /** Heading path this chunk sits under, outermost first. */
  headings: string[];
  text: string;
}

export interface RetrievedChunk {
  chunk: Chunk;
  /** Higher is more relevant. Scales differ between retrievers. */
  score: number;
}

/**
 * Finds the parts of the site relevant to a question.
 *
 * Kept to one method so the backing index can be anything — the lexical index
 * in this package, a vector column, Cloudflare Vectorize, or a hosted search
 * API — without the grounding skill or the route knowing which.
 */
export interface Retriever {
  retrieve(query: string, opts?: { limit?: number }): Promise<RetrievedChunk[]>;
}

/** Turns text into vectors. Supply one to use `embeddingRetriever`. */
export interface Embedder {
  /** Embed a batch. Must return one vector per input, in order. */
  embed(texts: string[]): Promise<number[][]>;
}
