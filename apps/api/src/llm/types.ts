export const EMBEDDING_DIMENSIONS = 768;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Any model backend: a hosted provider, Ollama, or the offline fake used in tests and demos. */
export interface LlmProvider {
  readonly name: string;
  /** Returns one unit-length vector of EMBEDDING_DIMENSIONS numbers per input text. */
  embed(texts: string[], kind: 'document' | 'query'): Promise<number[][]>;
  /** Streams the answer as text fragments. Stops early when signal is aborted. */
  streamChat(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<string>;
}

export function normalize(vector: number[]): number[] {
  const length = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / length);
}

/** Yields each line of a streamed HTTP body (used for SSE and NDJSON responses). */
export async function* readLines(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      yield buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
    }
  }
  if (buffer) yield buffer;
}
