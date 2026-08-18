import type { Chunk, SiteDocument } from "./types.js";

export interface ChunkOptions {
  /**
   * Rough target size in characters. Sections larger than this are split on
   * paragraph boundaries; smaller neighbouring sections are packed together.
   * Default 900 — a few paragraphs, small enough that several fit in a prompt.
   */
  maxChars?: number;
}

const DEFAULT_MAX_CHARS = 900;
const HEADING = /^(#{1,6})\s+(.*)$/;

/**
 * Split markdown into retrievable chunks along heading boundaries.
 *
 * Headings are kept as a breadcrumb on each chunk rather than discarded: on a
 * small-business site the heading ("Pricing", "Opening hours") often carries
 * more of the answer than the prose under it, and it gives the model something
 * concrete to cite.
 */
export function chunkMarkdown(doc: SiteDocument, opts: ChunkOptions = {}): Chunk[] {
  const maxChars = opts.maxChars ?? DEFAULT_MAX_CHARS;
  const sections = splitByHeading(doc.text);

  const chunks: Chunk[] = [];
  let index = 0;
  const push = (headings: string[], text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    // A heading immediately followed by a subheading yields a chunk with no
    // body. It carries nothing its children don't, and being short it scores
    // well on length normalisation — so it would displace the chunk that
    // actually answers the question.
    if (headings.length > 0 && trimmed === headings[headings.length - 1]) return;
    chunks.push({
      id: `${doc.id}#${index++}`,
      documentId: doc.id,
      title: doc.title,
      url: doc.url,
      headings,
      text: trimmed,
    });
  };

  for (const section of sections) {
    if (section.text.length <= maxChars) {
      push(section.headings, section.text);
      continue;
    }
    // Too long for one chunk: pack paragraphs up to the limit, so a split
    // never lands mid-sentence.
    let buffer = "";
    for (const para of section.text.split(/\n{2,}/)) {
      if (buffer && buffer.length + para.length + 2 > maxChars) {
        push(section.headings, buffer);
        buffer = para;
      } else {
        buffer = buffer ? `${buffer}\n\n${para}` : para;
      }
    }
    push(section.headings, buffer);
  }

  return chunks;
}

/** Chunk a whole site in one call. */
export function chunkSite(docs: SiteDocument[], opts?: ChunkOptions): Chunk[] {
  return docs.flatMap((doc) => chunkMarkdown(doc, opts));
}

interface Section {
  headings: string[];
  text: string;
}

function splitByHeading(markdown: string): Section[] {
  const sections: Section[] = [];
  // Heading text by level, so a chunk can report the full path it sits under.
  const stack: string[] = [];
  let current: Section = { headings: [], text: "" };

  for (const line of markdown.split("\n")) {
    const match = HEADING.exec(line);
    if (!match) {
      current.text += `${line}\n`;
      continue;
    }
    if (current.text.trim()) sections.push(current);

    const level = match[1]!.length;
    const heading = match[2]!.trim();
    stack.length = Math.min(stack.length, level - 1);
    stack[level - 1] = heading;
    const headings = stack.slice(0, level).filter(Boolean) as string[];

    // Seed the section with its own heading so the words in it are searchable.
    current = { headings, text: `${heading}\n` };
  }
  if (current.text.trim()) sections.push(current);

  return sections;
}
