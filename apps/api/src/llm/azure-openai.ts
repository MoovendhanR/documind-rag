import { EMBEDDING_DIMENSIONS, normalize, readLines, type ChatMessage, type LlmProvider } from './types';

interface AzureOpenAiOptions {
  apiKey: string;
  endpoint: string;
  chatDeployment: string;
  embeddingDeployment: string;
  apiVersion: string;
}

export function createAzureOpenAiProvider({
  apiKey,
  endpoint,
  chatDeployment,
  embeddingDeployment,
  apiVersion,
}: AzureOpenAiOptions): LlmProvider {
  const baseUrl = endpoint.replace(/\/+$/, '');
  const headers = { 'content-type': 'application/json', 'api-key': apiKey };

  async function post(deployment: string, operation: string, body: unknown, signal?: AbortSignal) {
    const url = new URL(
      `${baseUrl}/openai/deployments/${encodeURIComponent(deployment)}/${operation}`,
    );
    url.searchParams.set('api-version', apiVersion);
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error(`Azure OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  }

  return {
    name: 'azure-openai',
    async embed(texts) {
      const res = await post(embeddingDeployment, 'embeddings', {
        input: texts,
        dimensions: EMBEDDING_DIMENSIONS,
      });
      const json = (await res.json()) as { data: { index: number; embedding: number[] }[] };
      return json.data
        .sort((a, b) => a.index - b.index)
        .map(({ embedding }) => normalize(embedding));
    },
    async *streamChat(messages: ChatMessage[], signal?: AbortSignal) {
      const res = await post(
        chatDeployment,
        'chat/completions',
        { messages, temperature: 0.2, stream: true },
        signal,
      );
      if (!res.body) throw new Error('Azure OpenAI returned an empty chat response');
      for await (const line of readLines(res.body)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        const event = JSON.parse(data) as { choices?: { delta?: { content?: string | null } }[] };
        const text = event.choices?.[0]?.delta?.content;
        if (text) yield text;
      }
    },
  };
}
