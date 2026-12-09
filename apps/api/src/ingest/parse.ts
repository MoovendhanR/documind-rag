import type { PageText } from '../rag/chunker';

export const SUPPORTED_TYPES: Record<string, string> = {
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
};

/** Browsers often send .md files as text/plain or octet-stream, so trust the extension for text files. */
export function detectMimeType(filename: string, reported: string): string | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.txt')) return 'text/plain';
  return reported in SUPPORTED_TYPES ? reported : null;
}

export async function parseDocument(content: Uint8Array, mimeType: string): Promise<PageText[]> {
  if (mimeType === 'application/pdf') {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(content));
    const { text } = await extractText(pdf, { mergePages: false });
    return (text as string[]).map((pageText, i) => ({ page: i + 1, text: pageText }));
  }
  return [{ page: null, text: new TextDecoder().decode(content) }];
}
