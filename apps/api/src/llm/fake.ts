import { EMBEDDING_DIMENSIONS, normalize, type ChatMessage, type LlmProvider } from './types';

// Offline provider: no API key, deterministic output. Embeddings are hashed word counts, so texts
// sharing words land close together — enough for the retrieval pipeline to behave realistically.
function hashWord(word: string): number {
  let h = 2166136261;
  for (let i = 0; i < word.length; i++) {
    h ^= word.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % EMBEDDING_DIMENSIONS;
}

const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'of', 'to', 'in', 'and', 'or', 'what', 'how', 'for', 'on', 'it', 'do', 'does']);

export function fakeEmbedding(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (!STOP.has(word)) vector[hashWord(word)]! += 1;
  }
  return normalize(vector);
}

export function createFakeProvider(): LlmProvider {
  return {
    name: 'fake',
    async embed(texts) {
      return texts.map(fakeEmbedding);
    },
    async *streamChat(messages: ChatMessage[], signal?: AbortSignal) {
      const prompt = messages.at(-1)?.content ?? '';
      // Answer with the first sentence of source [1], cited — mimics a grounded model response.
      const source = /\[1\][^\n]*\n([\s\S]*?)(?:\n\n\[\d+\]|\n\nQuestion:)/.exec(prompt)?.[1]?.trim();
      const sentence = source?.split(/(?<=[.!?])\s/)[0];
      const answer = sentence ? `According to your documents, ${sentence} [1]` : "I couldn't find this in your documents.";
      for (const word of answer.split(/(?<= )/)) {
        if (signal?.aborted) return;
        yield word;
      }
    },
  };
}
