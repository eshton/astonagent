import type { Chunk, RetrievedChunk, Retriever } from "./types.js";

export interface KeywordRetrieverOptions {
  /** Results per query. Default 4. */
  limit?: number;
  /** Term-frequency saturation. Default 1.2 (the usual BM25 value). */
  k1?: number;
  /** Length normalisation, 0–1. Default 0.75 (the usual BM25 value). */
  b?: number;
  /**
   * Extra weight for terms appearing in a chunk's heading path. Default 2 —
   * on a small site the heading is often the answer ("Opening hours").
   */
  headingBoost?: number;
  /** Words ignored when scoring. Default: a small English + Hungarian list. */
  stopWords?: Iterable<string>;
}

/**
 * BM25 over the site's chunks, held in memory.
 *
 * Deliberately the default. A small-business site is a few dozen chunks, where
 * lexical search is accurate, needs no embedding API, adds no per-request
 * latency or cost, has nothing to keep in sync, and runs unchanged in a Worker.
 * Reach for `embeddingRetriever` when the corpus grows or when visitors phrase
 * questions in words the pages never use.
 */
export function keywordRetriever(chunks: Chunk[], opts: KeywordRetrieverOptions = {}): Retriever {
  const k1 = opts.k1 ?? 1.2;
  const b = opts.b ?? 0.75;
  const headingBoost = opts.headingBoost ?? 2;
  const defaultLimit = opts.limit ?? 4;
  const stop = new Set(opts.stopWords ?? DEFAULT_STOP_WORDS);

  // Index once at construction: the corpus is static between deploys.
  const docs = chunks.map((chunk) => {
    const bodyTerms = tokenize(chunk.text, stop);
    // Only the chunk's own heading is boosted. Ancestors are context — every
    // chunk on a page inherits them, so boosting them too would blur the
    // sections of a page together instead of telling them apart.
    const ownHeading = chunk.headings.at(-1);
    const ownTerms = ownHeading ? tokenize(ownHeading, stop) : [];
    const ancestorTerms = tokenize(chunk.headings.slice(0, -1).join(" "), stop);

    const counts = new Map<string, number>();
    for (const t of bodyTerms) counts.set(t, (counts.get(t) ?? 0) + 1);
    for (const t of ancestorTerms) counts.set(t, (counts.get(t) ?? 0) + 1);
    for (const t of ownTerms) counts.set(t, (counts.get(t) ?? 0) + headingBoost);

    return {
      chunk,
      counts,
      length: bodyTerms.length + ownTerms.length + ancestorTerms.length,
    };
  });

  const avgLength = docs.length ? docs.reduce((sum, d) => sum + d.length, 0) / docs.length : 0;

  const docFreq = new Map<string, number>();
  for (const doc of docs) {
    for (const term of doc.counts.keys()) docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
  }
  const vocabulary = [...docFreq.keys()];

  /**
   * Expand a query term to the indexed terms it should match.
   *
   * Without this, "weekend" misses "weekends" and "open" misses "opening" —
   * the kind of near-miss that makes a grounded agent answer from the wrong
   * section, which is worse than not answering. Prefix matching stands in for
   * a stemmer: it needs no dictionary and suits Hungarian, where inflection is
   * suffixed, as well as English plurals.
   */
  const expand = (term: string): string[] => {
    if (docFreq.has(term)) {
      // Exact hits still pick up longer inflections of the same stem.
      const inflections = vocabulary.filter((v) => v !== term && v.startsWith(term));
      return [term, ...inflections];
    }
    return vocabulary.filter(
      (v) =>
        (v.startsWith(term) || term.startsWith(v)) && Math.min(v.length, term.length) >= MIN_PREFIX,
    );
  };

  return {
    async retrieve(query, retrieveOpts) {
      const limit = retrieveOpts?.limit ?? defaultLimit;
      const terms = tokenize(query, stop);
      if (terms.length === 0 || docs.length === 0) return [];

      // Resolve each query term to the indexed terms it matches, once per
      // query rather than once per document.
      const matched = terms.flatMap(expand);
      if (matched.length === 0) return [];

      const scored: RetrievedChunk[] = [];
      for (const doc of docs) {
        let score = 0;
        for (const term of matched) {
          const tf = doc.counts.get(term);
          if (!tf) continue;
          const df = docFreq.get(term) ?? 0;
          // BM25 IDF, the +1 keeping it positive for terms in most documents.
          const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
          const norm = tf + k1 * (1 - b + (b * doc.length) / (avgLength || 1));
          score += idf * ((tf * (k1 + 1)) / norm);
        }
        if (score > 0) scored.push({ chunk: doc.chunk, score });
      }

      scored.sort((a, b2) => b2.score - a.score);
      return scored.slice(0, limit);
    },
  };
}

function tokenize(text: string, stop: Set<string>): string[] {
  return (
    text
      .toLowerCase()
      // Unicode-aware: Hungarian sites are a first-class target, so á/é/ő/ű
      // must not be treated as word boundaries.
      .split(/[^\p{L}\p{N}]+/u)
      .filter((t) => t.length > 1 && !stop.has(t))
  );
}

/** Shortest overlap that counts as a prefix match, to keep "on"/"one" apart. */
const MIN_PREFIX = 4;

const DEFAULT_STOP_WORDS = [
  // English — short function words included: without them "on" matches
  // "on site" and pulls an unrelated chunk to the top.
  "on",
  "in",
  "at",
  "of",
  "to",
  "it",
  "be",
  "by",
  "or",
  "if",
  "so",
  "as",
  "an",
  "we",
  "us",
  "do",
  "is",
  "my",
  "me",
  "no",
  "up",
  "who",
  "why",
  "the",
  "and",
  "for",
  "are",
  "but",
  "not",
  "you",
  "your",
  "with",
  "that",
  "this",
  "have",
  "has",
  "was",
  "were",
  "from",
  "what",
  "which",
  "when",
  "how",
  "can",
  "does",
  "did",
  "our",
  "their",
  "they",
  "there",
  "about",
  // Hungarian
  "és",
  "hogy",
  "nem",
  "egy",
  "az",
  "ez",
  "ezt",
  "azt",
  "mi",
  "mit",
  "meg",
  "van",
  "vagy",
  "volt",
  "lesz",
  "csak",
  "még",
  "már",
  "ha",
  "de",
  "is",
];
