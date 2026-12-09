import client from 'prom-client';

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

export const httpRequests = new client.Counter({
  name: 'documind_http_requests_total',
  help: 'HTTP requests by method, route and status code',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [registry],
});

export const httpDuration = new client.Histogram({
  name: 'documind_http_request_duration_seconds',
  help: 'HTTP request duration',
  labelNames: ['method', 'route'] as const,
  buckets: [0.01, 0.05, 0.1, 0.3, 1, 3, 10],
  registers: [registry],
});

export const questionsAsked = new client.Counter({
  name: 'documind_questions_total',
  help: 'Questions answered, by resulting answer status',
  labelNames: ['status'] as const,
  registers: [registry],
});

export const ingestJobs = new client.Counter({
  name: 'documind_ingest_jobs_total',
  help: 'Document ingestion jobs by result',
  labelNames: ['result'] as const,
  registers: [registry],
});
