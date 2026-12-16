import type { Config } from '../config';
import { createAzureOpenAiProvider } from './azure-openai';
import { createFakeProvider } from './fake';
import { createGeminiProvider } from './gemini';
import { createOllamaProvider } from './ollama';
import type { LlmProvider } from './types';

export * from './types';

export function createLlmProvider(config: Config['llm']): LlmProvider {
  switch (config.provider) {
    case 'gemini':
      return createGeminiProvider({
        apiKey: config.geminiApiKey!,
        chatModel: config.geminiChatModel,
        embedModel: config.geminiEmbedModel,
      });
    case 'azure-openai':
      return createAzureOpenAiProvider({
        apiKey: config.azureOpenaiApiKey!,
        endpoint: config.azureOpenaiEndpoint!,
        chatDeployment: config.azureOpenaiDeploymentName!,
        embeddingDeployment: config.azureOpenaiEmbeddingDeploymentName!,
        apiVersion: config.azureOpenaiVersion,
      });
    case 'ollama':
      return createOllamaProvider({
        url: config.ollamaUrl,
        chatModel: config.ollamaChatModel,
        embedModel: config.ollamaEmbedModel,
      });
    default:
      return createFakeProvider();
  }
}
