import { z } from 'zod';

const bool = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  // Leave empty to use an embedded Postgres (PGlite) stored in ./.data — handy for local dev without Docker.
  DATABASE_URL: z.string().optional(),
  // Leave empty to process uploads in the API process instead of a BullMQ worker.
  REDIS_URL: z.string().optional(),
  JWT_SECRET: z.string().min(32).optional(),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  LLM_PROVIDER: z.enum(['fake', 'gemini', 'ollama', 'azure-openai']).default('fake'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_CHAT_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_EMBED_MODEL: z.string().default('gemini-embedding-001'),
  AZURE_OPENAI_API_KEY: z.string().optional(),
  AZURE_OPENAI_ENDPOINT: z.string().url().optional(),
  AZURE_OPENAI_DEPLOYMENT_NAME: z.string().optional(),
  AZURE_OPENAI_EMBEDDING_DEPLOYMENT_NAME: z.string().optional(),
  AZURE_OPENAI_VERSION: z.string().default('2024-12-01-preview'),
  OLLAMA_URL: z.string().url().default('http://localhost:11434'),
  OLLAMA_CHAT_MODEL: z.string().default('llama3.2'),
  OLLAMA_EMBED_MODEL: z.string().default('nomic-embed-text'),
  // Answers scoring below this go to the human review queue.
  REVIEW_THRESHOLD: z.coerce.number().min(0).max(1).default(0.55),
  // Mask emails, phone numbers, PAN, Aadhaar and card numbers before text is embedded or sent to the LLM.
  REDACT_DOCUMENT_PII: bool.default('true'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(10),
  // Folder with the built web app. When set, the API also serves the UI, so one service hosts everything.
  WEB_DIST_DIR: z.string().optional(),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const e = envSchema.parse(env);
  if (e.NODE_ENV === 'production' && !e.JWT_SECRET) {
    throw new Error('JWT_SECRET (at least 32 characters) is required in production');
  }
  if (e.LLM_PROVIDER === 'gemini' && !e.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required when LLM_PROVIDER=gemini');
  }
  if (e.LLM_PROVIDER === 'azure-openai') {
    const missing = [
      ['AZURE_OPENAI_API_KEY', e.AZURE_OPENAI_API_KEY],
      ['AZURE_OPENAI_ENDPOINT', e.AZURE_OPENAI_ENDPOINT],
      ['AZURE_OPENAI_DEPLOYMENT_NAME', e.AZURE_OPENAI_DEPLOYMENT_NAME],
      ['AZURE_OPENAI_EMBEDDING_DEPLOYMENT_NAME', e.AZURE_OPENAI_EMBEDDING_DEPLOYMENT_NAME],
    ].filter(([, value]) => !value).map(([name]) => name);
    if (missing.length) {
      throw new Error(`Missing required Azure OpenAI settings: ${missing.join(', ')}`);
    }
  }
  return {
    nodeEnv: e.NODE_ENV,
    isProd: e.NODE_ENV === 'production',
    port: e.PORT,
    databaseUrl: e.DATABASE_URL || undefined,
    redisUrl: e.REDIS_URL || undefined,
    jwtSecret: e.JWT_SECRET ?? 'dev-only-secret-change-me-dev-only-secret',
    accessTtlSeconds: e.ACCESS_TOKEN_TTL_SECONDS,
    refreshTtlDays: e.REFRESH_TOKEN_TTL_DAYS,
    llm: {
      provider: e.LLM_PROVIDER,
      geminiApiKey: e.GEMINI_API_KEY,
      geminiChatModel: e.GEMINI_CHAT_MODEL,
      geminiEmbedModel: e.GEMINI_EMBED_MODEL,
      azureOpenaiApiKey: e.AZURE_OPENAI_API_KEY,
      azureOpenaiEndpoint: e.AZURE_OPENAI_ENDPOINT,
      azureOpenaiDeploymentName: e.AZURE_OPENAI_DEPLOYMENT_NAME,
      azureOpenaiEmbeddingDeploymentName: e.AZURE_OPENAI_EMBEDDING_DEPLOYMENT_NAME,
      azureOpenaiVersion: e.AZURE_OPENAI_VERSION,
      ollamaUrl: e.OLLAMA_URL,
      ollamaChatModel: e.OLLAMA_CHAT_MODEL,
      ollamaEmbedModel: e.OLLAMA_EMBED_MODEL,
    },
    reviewThreshold: e.REVIEW_THRESHOLD,
    redactDocumentPii: e.REDACT_DOCUMENT_PII,
    googleClientId: e.GOOGLE_CLIENT_ID || undefined,
    maxUploadBytes: Math.round(e.MAX_UPLOAD_MB * 1024 * 1024),
    webDistDir: e.WEB_DIST_DIR || undefined,
  };
}
