import { normalize, readLines, type ChatMessage, type LlmProvider } from './types';

interface OllamaOptions {
  url: string;
  chatModel: string;
  embedModel: string;
}

/** Fully local models through Ollama. The default embedding model (nomic-embed-text) outputs 768 dimensions. */
export function createOllamaProvider({ url, chatModel, embedModel }: OllamaOptions): LlmProvider {
  async function post(path: string, body: unknown, signal?: AbortSignal) {
    const res = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  }

  return {
    name: 'ollama',
    async embed(texts) {
      const res = await post('/api/embed', { model: embedModel, input: texts });
      const json = (await res.json()) as { embeddings: number[][] };
      return json.embeddings.map(normalize);
    },
    async *streamChat(messages: ChatMessage[], signal?: AbortSignal) {
      const res = await post('/api/chat', { model: chatModel, messages, stream: true, options: { temperature: 0.2 } }, signal);
      for await (const line of readLines(res.body!)) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
        if (event.message?.content) yield event.message.content;
        if (event.done) return;
      }
    },
  };
}
