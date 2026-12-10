export interface PageText {
  page: number | null;
  text: string;
}

export interface Chunk {
  ordinal: number;
  page: number | null;
  content: string;
}

export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
}

/**
 * Splits pages into overlapping chunks of about maxChars, breaking on paragraph and sentence
 * boundaries. The overlap keeps a fact that spans two chunks findable from either side.
 */
export function chunkPages(pages: PageText[], { maxChars = 1000, overlapChars = 150 }: ChunkOptions = {}): Chunk[] {
  const chunks: Chunk[] = [];

  for (const { page, text } of pages) {
    const pieces = text
      .split(/\n\s*\n/)
      .map((p) => stripMarkdown(p).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .flatMap((p) => splitLong(p, maxChars));

    let current = '';
    const flush = () => {
      if (!current.trim()) return;
      chunks.push({ ordinal: chunks.length, page, content: current.trim() });
      current = tail(current, overlapChars);
    };

    for (const piece of pieces) {
      if (current && current.length + piece.length + 1 > maxChars) flush();
      current = current ? `${current} ${piece}` : piece;
    }
    // Don't emit a chunk that is only the overlap carried from the previous one.
    if (current.trim() && !chunks.at(-1)?.content.endsWith(current.trim())) {
      chunks.push({ ordinal: chunks.length, page, content: current.trim() });
    }
  }
  return chunks;
}

/**
 * Removes Markdown syntax so chunks, citations and answers read as plain text.
 * A heading becomes "Heading:" so it still labels the paragraph that follows it.
 */
export function stripMarkdown(paragraph: string): string {
  const heading = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/.exec(paragraph);
  if (heading && !paragraph.trim().includes('\n')) return `${heading[1]}:`;
  return paragraph
    .replace(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/gm, '$1:') // headings inside a paragraph
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '') // list bullets and numbers
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and images keep their text
    .replace(/(\*\*|__)(.+?)\1/g, '$2') // bold
    .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, '$1$2') // italics
    .replace(/`([^`]+)`/g, '$1'); // inline code
}

/** Breaks an over-long paragraph on sentence ends, then hard-wraps anything still too long. */
function splitLong(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) return [paragraph];
  const out: string[] = [];
  let current = '';
  for (const sentence of paragraph.split(/(?<=[.!?])\s+/)) {
    if (current && current.length + sentence.length + 1 > maxChars) {
      out.push(current);
      current = '';
    }
    if (sentence.length > maxChars) {
      for (let i = 0; i < sentence.length; i += maxChars) out.push(sentence.slice(i, i + maxChars));
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Last n characters, trimmed forward to a word boundary. */
function tail(text: string, n: number): string {
  if (n <= 0 || text.length <= n) return n <= 0 ? '' : text;
  const slice = text.slice(-n);
  const space = slice.indexOf(' ');
  return space >= 0 ? slice.slice(space + 1) : slice;
}
