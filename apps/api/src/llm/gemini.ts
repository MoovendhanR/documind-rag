import { EMBEDDING_DIMENSIONS, normalize, readLines, type ChatMessage, type LlmProvider } from './types';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const BATCH = 100;

interface GeminiOptions {
  apiKey: string;
  chatModel: string;
  embedModel: string;
}

export function createGeminiProvider({ apiKey, chatModel, embedModel }: GeminiOptions): LlmProvider {
  // The key goes in a header, never the URL, so it can't leak into proxy or access logs.
  const headers = { 'content-type': 'application/json', 'x-goog-api-key': apiKey };

  async function post(path: string, body: unknown, signal?: AbortSignal) {
    const res = await fetch(`${BASE}/${path}`, { method: 'POST', headers, body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  }

  return {
    name: 'gemini',
    async embed(texts, kind) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const batch = texts.slice(i, i + BATCH);
        const res = await post(`models/${embedModel}:batchEmbedContents`, {
          requests: batch.map((text) => ({
            model: `models/${embedModel}`,
            content: { parts: [{ text }] },
            taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
            outputDimensionality: EMBEDDING_DIMENSIONS,
          })),
        });
        const json = (await res.json()) as { embeddings: { values: number[] }[] };
        // Reduced-dimension embeddings must be re-normalised before cosine search.
        out.push(...json.embeddings.map((e) => normalize(e.values)));
      }
      return out;
    },
    async *streamChat(messages: ChatMessage[], signal?: AbortSignal) {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const res = await post(
        `models/${chatModel}:streamGenerateContent?alt=sse`,
        {
          systemInstruction: system ? { parts: [{ text: system }] } : undefined,
          contents: messages
            .filter((m) => m.role !== 'system')
            .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
          generationConfig: { temperature: 0.2 },
        },
        signal,
      );
      for await (const line of readLines(res.body!)) {
        if (!line.startsWith('data:')) continue;
        const event = JSON.parse(line.slice(5)) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        const text = event.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
        if (text) yield text;
      }
    },
  };
}
