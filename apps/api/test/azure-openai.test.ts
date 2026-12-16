import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config';
import { createAzureOpenAiProvider } from '../src/llm/azure-openai';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Azure OpenAI provider', () => {
  it('uses the configured deployments, requests 768-dimensional embeddings, and streams chat text', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              { index: 1, embedding: [0, 1, ...new Array(766).fill(0)] },
              { index: 0, embedding: [1, 0, ...new Array(766).fill(0)] },
            ],
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n'),
      );
    vi.stubGlobal('fetch', fetchMock);
    const provider = createAzureOpenAiProvider({
      apiKey: 'test-secret',
      endpoint: 'https://example.openai.azure.com/',
      chatDeployment: 'chat-deployment',
      embeddingDeployment: 'embedding-deployment',
      apiVersion: '2024-12-01-preview',
    });

    const embeddings = await provider.embed(['first', 'second'], 'document');
    const chunks: string[] = [];
    for await (const chunk of provider.streamChat([{ role: 'user', content: 'Hi' }])) chunks.push(chunk);

    expect(embeddings).toHaveLength(2);
    expect(embeddings[0]![0]).toBe(1);
    expect(embeddings[1]![1]).toBe(1);
    expect(chunks.join('')).toBe('Hello');

    const embeddingRequest = fetchMock.mock.calls[0]!;
    const embeddingUrl = new URL(embeddingRequest[0] as URL);
    expect(embeddingUrl.pathname).toBe('/openai/deployments/embedding-deployment/embeddings');
    expect(embeddingUrl.searchParams.get('api-version')).toBe('2024-12-01-preview');
    expect((JSON.parse(embeddingRequest[1]!.body as string) as { dimensions: number }).dimensions).toBe(768);
    expect((embeddingRequest[1]!.headers as Record<string, string>)['api-key']).toBe('test-secret');

    const chatUrl = new URL(fetchMock.mock.calls[1]![0] as URL);
    expect(chatUrl.pathname).toBe('/openai/deployments/chat-deployment/chat/completions');
  });

  it('requires an embedding deployment when Azure OpenAI is selected', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        LLM_PROVIDER: 'azure-openai',
        AZURE_OPENAI_API_KEY: 'test-secret',
        AZURE_OPENAI_ENDPOINT: 'https://example.openai.azure.com',
        AZURE_OPENAI_DEPLOYMENT_NAME: 'chat-deployment',
      }),
    ).toThrow('AZURE_OPENAI_EMBEDDING_DEPLOYMENT_NAME');
  });
});
