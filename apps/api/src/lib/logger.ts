import pino from 'pino';

// Structured JSON logs. Credentials are removed even if someone logs a whole request by mistake.
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.token', '*.refreshToken'],
    censor: '[REDACTED]',
  },
});

export type Logger = typeof logger;
